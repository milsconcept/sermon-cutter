import { useRef, useState } from 'react';
import { BookOpen, Check, Copy, RefreshCw, Upload, X } from 'lucide-react';
import type {
  BlendMode,
  BrollCoverage,
  OverlayDesignDefaults,
  OverlayVisibilitySettings,
  PunchlineDensity,
} from '../types/project';
import {
  DEFAULT_BASE_BACKGROUND,
  FAMILY_LABELS,
  FAMILY_SETTINGS_KEY,
  styleMeta,
  getDesignDefaults,
  projectHasVideo,
  themeOf,
} from '../render/overlayDesign';
import { OverlayBackgroundPicker, OverlayDesignEditor, ThemePackGrid } from './OverlayDesignControls';
import { useDialogLightDismiss } from '../hooks/useDialogLightDismiss';
import { fetchBibleFromUrl, parseBibleFileContent } from '../analysis/bibleLibrary';
import { BibleLibraryBrowser } from './BibleLibraryBrowser';
import { formatTimecode, parseTimecodeInput } from '../lib/timeMap';
import { resolvePunchlineConflictsAndDensity } from '../llm/orchestrator';
import { AVAILABLE_FONTS } from '../render/fontLoader';
import { useProjectStore } from '../store/useProjectStore';
import { clampShiftFrames, loadNudgePrefs, nudgeFps, saveNudgePrefs } from '../lib/nudgePrefs';

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
}

/** How far Shift + ←/→ moves the playhead (app-wide, saved on this computer). */
function TimelineKeysSettings() {
  const [frames, setFrames] = useState(() => loadNudgePrefs().shiftFrames);
  const [text, setText] = useState(() => String(loadNudgePrefs().shiftFrames));
  const fps = nudgeFps();
  return (
    <fieldset className="space-y-3 rounded-xl border border-white/10 p-4">
      <legend className="px-2 font-semibold text-sm text-[#FF6B2B]">Timeline Keys</legend>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
        <label className="space-y-1">
          <span className="text-[#b5b8cc]">Shift + ← / → moves (frames)</span>
          <input
            type="number"
            min={1}
            max={600}
            aria-label="Frames Shift plus arrow moves"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              const raw = Number(e.target.value);
              if (e.target.value.trim() === '' || !Number.isFinite(raw) || raw < 1) return;
              const n = clampShiftFrames(raw);
              setFrames(n);
              saveNudgePrefs({ shiftFrames: n });
            }}
            onBlur={() => setText(String(frames))}
            className="w-full rounded-lg bg-[#090a0f] border border-white/15 px-3 py-2 font-mono"
          />
        </label>
        <p className="text-[11px] text-[#8b8ea3] leading-snug">
          {frames} frames = {(frames / fps).toFixed(2)} s at {fps} fps (your export frame rate).
        </p>
      </div>
      <p className="text-[11px] text-[#8b8ea3] leading-snug">
        ← / → one frame · Alt + ← / → previous / next word · Home start of timeline · End end of timeline
      </p>
    </fieldset>
  );
}

/** A masked API key field with a Copy button beside it. */
function ApiKeyInput({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
}) {
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
    window.setTimeout(() => setCopied(null), 1600);
  };
  const empty = value.trim().length === 0;
  return (
    <div className="flex items-stretch gap-1.5">
      <input
        type="password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="min-w-0 flex-1 rounded-lg bg-[#090a0f] border border-white/15 px-3 py-2 font-mono"
      />
      <button
        type="button"
        onClick={() => void copy()}
        disabled={empty}
        aria-label={`Copy ${label}`}
        title={empty ? 'No key to copy' : `Copy ${label}`}
        className={`shrink-0 inline-flex items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
          copied === 'ok'
            ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
            : copied === 'fail'
              ? 'border-red-400/50 bg-red-500/15 text-red-200'
              : 'border-white/15 bg-white/10 hover:bg-white/15 text-[#d9dbe6]'
        }`}
      >
        {copied === 'ok' ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
        {copied === 'ok' ? 'Copied' : copied === 'fail' ? 'Failed' : 'Copy'}
      </button>
    </div>
  );
}

export function SettingsDialog({ open, onClose }: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const project = useProjectStore((s) => s.project);
  const apiKeys = useProjectStore((s) => s.apiKeys);
  const setApiKeys = useProjectStore((s) => s.setApiKeys);
  const updateSettings = useProjectStore((s) => s.updateSettings);
  const applyThemePack = useProjectStore((s) => s.applyThemePack);
  const setThemeColor = useProjectStore((s) => s.setThemeColor);
  const theme = themeOf(project.settings);
  const setOverlayVisibility = useProjectStore((s) => s.setOverlayVisibility);
  const updateBrand = useProjectStore((s) => s.updateBrand);
  const setAllClips = useProjectStore((s) => s.setAllClips);
  const installBibleVersion = useProjectStore((s) => s.installBibleVersion);

  const [liveGeminiModels, setLiveGeminiModels] = useState<string[]>([
    'gemini-3.5-flash-lite',
    'gemini-3.6-flash',
    'gemini-3.8-flash',
  ]);
  const [probing, setProbing] = useState(false);
  const [probeMsg, setProbeMsg] = useState<string | null>(null);
  const [bibleCodeInput, setBibleCodeInput] = useState('WEB');
  const [bibleUrlInput, setBibleUrlInput] = useState('');
  const [bibleBusy, setBibleBusy] = useState(false);
  const [bibleStatus, setBibleStatus] = useState<string | null>(null);

  useDialogLightDismiss(dialogRef, open, onClose);

  const probeGeminiModels = async () => {
    if (!apiKeys.geminiKey.trim()) {
      setProbeMsg('Paste your Google Gemini API key first.');
      return;
    }
    setProbing(true);
    setProbeMsg(null);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
          apiKeys.geminiKey.trim(),
        )}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        models?: Array<{ name: string; supportedGenerationMethods?: string[] }>;
      };
      const names = (json.models ?? [])
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => m.name.replace(/^models\//, ''))
        .filter((n) => n.includes('gemini'));
      if (names.length > 0) {
        setLiveGeminiModels(names);
        setProbeMsg(`Verified key — ${names.length} Gemini models available.`);
      } else {
        setProbeMsg('Key responded, but no generateContent models were listed.');
      }
    } catch (err) {
      setProbeMsg(`Check failed: ${(err as Error).message}`);
    } finally {
      setProbing(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="settings-title"
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="w-full max-w-3xl bg-[#12141e] text-[#f4f2eb] border border-white/15 rounded-2xl shadow-2xl open:flex open:flex-col overflow-hidden max-h-[88vh]"
      style={{ overflow: 'hidden' }}
    >
      <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 shrink-0">
        <div>
          <h1 id="settings-title" className="text-lg font-semibold">
            Studio Settings
          </h1>
          <p className="text-xs text-[#989ab0]">
            Keys stay strictly in browser IndexedDB. Free-tier rate guardrails enabled by default.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="p-2 rounded-lg text-[#989ab0] hover:text-white hover:bg-white/10"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-6 space-y-6 overflow-y-auto flex-1 min-h-0 sc-scroll text-xs">
        <TimelineKeysSettings />

        {/* AI Provider & Free-Tier Guardrails */}
        <fieldset className="space-y-3 rounded-xl border border-white/10 p-4">
          <legend className="px-2 font-semibold text-sm text-[#FF6B2B]">
            AI Provider & Free-Tier Guardrails
          </legend>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[#b5b8cc]">Default Provider</span>
              <select
                value={project.settings.llmProvider}
                onChange={(e) =>
                  updateSettings({
                    llmProvider: e.target.value as 'gemini' | 'claude',
                  })
                }
                className="w-full rounded-lg bg-[#090a0f] border border-white/15 px-3 py-2"
              >
                <option value="gemini">Google Gemini (Default)</option>
                <option value="claude">Anthropic Claude</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[#b5b8cc]">Requests Per Minute (RPM Limit)</span>
              <input
                type="number"
                min={2}
                max={60}
                value={project.settings.rpmLimit}
                onChange={(e) =>
                  updateSettings({ rpmLimit: Math.max(2, Number(e.target.value)) })
                }
                className="w-full rounded-lg bg-[#090a0f] border border-white/15 px-3 py-2 font-mono"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block space-y-1">
                <span className="text-[#b5b8cc]">Gemini API Key (AI Studio)</span>
                <ApiKeyInput
                  value={apiKeys.geminiKey}
                  onChange={(v) => void setApiKeys({ geminiKey: v })}
                  placeholder="AIza..."
                  label="Gemini API key"
                />
              </label>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Gemini model"
                  value={project.settings.geminiModel}
                  onChange={(e) => updateSettings({ geminiModel: e.target.value })}
                  className="flex-1 rounded-lg bg-[#090a0f] border border-white/15 px-2.5 py-1.5"
                >
                  {liveGeminiModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void probeGeminiModels()}
                  disabled={probing}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/10 hover:bg-white/15 px-2.5 py-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
                  Test Key
                </button>
              </div>
              {probeMsg && <p className="text-[11px] text-teal-300">{probeMsg}</p>}
            </div>

            <div className="space-y-1.5">
              <label className="block space-y-1">
                <span className="text-[#b5b8cc]">Anthropic Claude API Key</span>
                <ApiKeyInput
                  value={apiKeys.claudeKey}
                  onChange={(v) => void setApiKeys({ claudeKey: v })}
                  placeholder="sk-ant-..."
                  label="Claude API key"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[#b5b8cc]">Claude Model</span>
                <input
                  type="text"
                  value={project.settings.claudeModel}
                  onChange={(e) => updateSettings({ claudeModel: e.target.value })}
                  className="w-full rounded-lg bg-[#090a0f] border border-white/15 px-2.5 py-1.5 font-mono"
                />
              </label>
            </div>
          </div>

          <label className="flex items-start gap-2.5 cursor-pointer rounded-lg bg-white/[0.03] p-3">
            <input
              type="checkbox"
              checked={project.settings.geminiFreeTierSafe}
              onChange={(e) =>
                updateSettings({ geminiFreeTierSafe: e.target.checked })
              }
              className="mt-0.5"
            />
            <span>
              <strong className="text-[#f4f2eb]">Free-Tier Safe Windowing (Recommended)</strong>
              <span className="block text-[#989ab0]">
                Uses 15-min chunks + cached IndexedDB checkpoints + 8 RPM pacing (~14–18 total calls on a 77-min sermon instead of ~70). Uncheck for 6-min / 30s-overlap precision chunks.
              </span>
            </span>
          </label>
        </fieldset>

        {/* Brand & Kinetic Defaults */}
        <fieldset className="space-y-3 rounded-xl border border-white/10 p-4">
          <legend className="px-2 font-semibold text-sm text-[#FF6B2B]">
            Brand Colors, Typography & Motion
          </legend>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {(
              [
                ['primaryColor', 'Primary'],
                ['secondaryColor', 'Secondary'],
                ['accentColor', 'Accent'],
                ['backgroundColor', 'Background'],
                ['textColor', 'Text'],
              ] as const
            ).map(([field, label]) => (
              <label key={field} className="space-y-1">
                <span className="text-[#b5b8cc]">{label}</span>
                <input
                  type="color"
                  value={project.meta.brand[field]}
                  onChange={(e) => updateBrand({ [field]: e.target.value })}
                  className="w-full h-9 rounded bg-[#090a0f] border border-white/15 cursor-pointer"
                />
              </label>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-[#b5b8cc]">Heading Font</span>
              <select
                value={project.meta.brand.headingFont}
                onChange={(e) => updateBrand({ headingFont: e.target.value })}
                className="w-full rounded-lg bg-[#090a0f] border border-white/15 px-3 py-2"
              >
                {AVAILABLE_FONTS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#b5b8cc]">Body Font</span>
              <select
                value={project.meta.brand.bodyFont}
                onChange={(e) => updateBrand({ bodyFont: e.target.value })}
                className="w-full rounded-lg bg-[#090a0f] border border-white/15 px-3 py-2"
              >
                {AVAILABLE_FONTS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#b5b8cc]">Default Layer Blend Mode</span>
              <select
                value={project.settings.defaultBlendMode}
                onChange={(e) =>
                  updateSettings({ defaultBlendMode: e.target.value as BlendMode })
                }
                className="w-full rounded-lg bg-[#090a0f] border border-white/15 px-3 py-2"
              >
                {(['difference', 'screen', 'overlay', 'soft-light', 'exclusion', 'source-over'] as BlendMode[]).map(
                  (m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ),
                )}
              </select>
            </label>
          </div>
        </fieldset>

        {/* Density, End Finder & Auto-Fill Timings */}
        <fieldset className="space-y-3 rounded-xl border border-white/10 p-4">
          <legend className="px-2 font-semibold text-sm text-[#FF6B2B]">
            Analysis & Auto-Fill Timings
          </legend>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="space-y-1">
              <span className="text-[#b5b8cc]">Punchline Density</span>
              <select
                value={project.settings.punchlineDensity}
                onChange={(e) => {
                  const nextDensity = e.target.value as PunchlineDensity;
                  updateSettings({ punchlineDensity: nextDensity });
                  if (project.clips.some((c) => c.track === 'punchline')) {
                    setAllClips(
                      resolvePunchlineConflictsAndDensity(
                        project.clips,
                        nextDensity,
                        project.cuts,
                      ),
                    );
                  }
                }}
                className="w-full rounded-lg bg-[#090a0f] border border-white/15 px-2.5 py-2"
              >
                <option value="light">Light</option>
                <option value="normal">Normal</option>
                <option value="dense">Dense (Default)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#b5b8cc]">B-Roll Coverage</span>
              <select
                value={project.settings.brollCoverage}
                onChange={(e) =>
                  updateSettings({
                    brollCoverage: e.target.value as BrollCoverage,
                  })
                }
                className="w-full rounded-lg bg-[#090a0f] border border-white/15 px-2.5 py-2"
              >
                <option value="key-moments">Key moments</option>
                <option value="normal">Normal (20–25s/shot)</option>
                <option value="heavy">Heavy</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#b5b8cc]">End Window Start</span>
              <input
                type="text"
                defaultValue={formatTimecode(project.settings.endFinderWindow.start)}
                onBlur={(e) => {
                  const v = parseTimecodeInput(e.target.value);
                  if (v !== null)
                    updateSettings({
                      endFinderWindow: {
                        ...project.settings.endFinderWindow,
                        start: v,
                      },
                    });
                }}
                className="w-full rounded-lg bg-[#090a0f] border border-white/15 px-2.5 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#b5b8cc]">End Window End</span>
              <input
                type="text"
                defaultValue={formatTimecode(project.settings.endFinderWindow.end)}
                onBlur={(e) => {
                  const v = parseTimecodeInput(e.target.value);
                  if (v !== null)
                    updateSettings({
                      endFinderWindow: {
                        ...project.settings.endFinderWindow,
                        end: v,
                      },
                    });
                }}
                className="w-full rounded-lg bg-[#090a0f] border border-white/15 px-2.5 py-2 font-mono"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <label className="space-y-1">
              <span className="text-[#b5b8cc]">Target Min Duration (min)</span>
              <input
                type="number"
                min={5}
                max={90}
                value={project.settings.targetClipMinutes?.min ?? 30}
                onChange={(e) => {
                  const min = Math.max(5, Math.min(90, Number(e.target.value) || 30));
                  const prevMax = project.settings.targetClipMinutes?.max ?? 35;
                  updateSettings({
                    targetClipMinutes: { min, max: Math.max(min + 1, prevMax) },
                  });
                }}
                className="w-full rounded-lg bg-[#090a0f] border border-white/15 px-2.5 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#b5b8cc]">Target Max Duration (min)</span>
              <input
                type="number"
                min={6}
                max={120}
                value={project.settings.targetClipMinutes?.max ?? 35}
                onChange={(e) => {
                  const min = project.settings.targetClipMinutes?.min ?? 30;
                  const max = Math.max(min + 1, Math.min(120, Number(e.target.value) || 35));
                  updateSettings({ targetClipMinutes: { min, max } });
                }}
                className="w-full rounded-lg bg-[#090a0f] border border-white/15 px-2.5 py-2 font-mono"
              />
            </label>
            <label className="flex items-center gap-2 cursor-pointer pb-2">
              <input
                type="checkbox"
                checked={project.settings.useRelativeEndWindow !== false}
                onChange={(e) =>
                  updateSettings({ useRelativeEndWindow: e.target.checked })
                }
              />
              <span>Offset end window from detected sermon start (+ applied cuts)</span>
            </label>
          </div>

          <div className="flex flex-wrap gap-4 pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={project.settings.includeOptionalBroll}
                onChange={(e) =>
                  updateSettings({ includeOptionalBroll: e.target.checked })
                }
              />
              <span>Include optional short B-roll (10–25s)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={project.settings.scriptureWordSyncDefault}
                onChange={(e) =>
                  updateSettings({ scriptureWordSyncDefault: e.target.checked })
                }
              />
              <span>Word-by-word scripture highlight by default</span>
            </label>
          </div>
        </fieldset>

        {/* Bible Translations Library */}
        <fieldset className="space-y-3 rounded-xl border border-white/10 p-4">
          <legend className="px-2 font-semibold text-sm text-[#FF6B2B] inline-flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
            Bible Library
          </legend>

          <BibleLibraryBrowser />

          <details className="group rounded-lg border border-white/10 px-3 py-2">
            <summary className="cursor-pointer text-[11px] text-[#989ab0] hover:text-white select-none">
              Advanced: import from a custom URL or a local file (Zefania / OSIS / Beblia XML, JSON)
            </summary>
          <div className="mt-2 grid grid-cols-1 sm:grid-cols-[110px_1fr_auto_auto] gap-2 items-center">
            <input
              type="text"
              value={bibleCodeInput}
              onChange={(e) => setBibleCodeInput(e.target.value)}
              placeholder="e.g. NKJV"
              aria-label="Bible version code"
              className="rounded-lg bg-[#090a0f] border border-white/15 px-2.5 py-1.5 font-mono text-xs"
            />
            <input
              type="url"
              value={bibleUrlInput}
              onChange={(e) => setBibleUrlInput(e.target.value)}
              placeholder="Raw GitHub JSON/XML URL (Zefania, OSIS, Beblia, thiagobodruk)..."
              aria-label="Custom Bible JSON or XML URL"
              className="rounded-lg bg-[#090a0f] border border-white/15 px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              disabled={bibleBusy || !bibleUrlInput.trim()}
              onClick={async () => {
                setBibleBusy(true);
                setBibleStatus('Downloading & parsing Bible dataset…');
                try {
                  const installed = await fetchBibleFromUrl(
                    bibleUrlInput.trim(),
                    bibleCodeInput || 'CUSTOM',
                  );
                  await installBibleVersion(installed);
                  setBibleUrlInput('');
                  setBibleStatus(
                    `Installed ${installed.id} (${installed.dataset.books.length} books).`,
                  );
                } catch (err) {
                  setBibleStatus(`Import failed: ${(err as Error).message}`);
                } finally {
                  setBibleBusy(false);
                }
              }}
              className="rounded-lg bg-[#FF6B2B] text-[#090a0f] px-3 py-1.5 font-semibold text-xs disabled:opacity-40"
            >
              Fetch URL
            </button>
            <label className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-2.5 py-1.5 text-xs cursor-pointer">
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Upload JSON/XML</span>
              <input
                type="file"
                accept=".json,.xml,application/json,text/xml,application/xml"
                className="sr-only"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.currentTarget.value = '';
                  if (!file) return;
                  setBibleBusy(true);
                  setBibleStatus(`Parsing ${file.name}…`);
                  try {
                    const text = await file.text();
                    const { dataset, format } = parseBibleFileContent(text, file.name);
                    const id =
                      bibleCodeInput.trim().toUpperCase() ||
                      file.name.replace(/\.[^.]+$/, '').slice(0, 8).toUpperCase();
                    await installBibleVersion({
                      id,
                      name: `${id} (${file.name})`,
                      format,
                      installedAt: Date.now(),
                      dataset,
                    });
                    setBibleStatus(
                      `Installed ${id} from file (${dataset.books.length} books).`,
                    );
                  } catch (err) {
                    setBibleStatus(`File parse error: ${(err as Error).message}`);
                  } finally {
                    setBibleBusy(false);
                  }
                }}
              />
            </label>
          </div>

          {bibleStatus && <p className="mt-2 text-[11px] text-teal-300">{bibleStatus}</p>}
          </details>
        </fieldset>

        {/* Overlay Tags Visibility */}
        <fieldset className="space-y-3 rounded-xl border border-white/10 p-4">
          <div className="flex items-center justify-between gap-2">
            <legend className="px-2 font-semibold text-sm text-[#FF6B2B]">
              Overlay Tags Visibility
            </legend>
            <div className="flex gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() =>
                  setOverlayVisibility({
                    churchWatermark: true,
                    title: true,
                    nowMinistering: true,
                    scripture: true,
                    punchline: true,
                    broll: true,
                    caption: true,
                    text: true,
                    shape: true,
                    points: true,
                  })
                }
                className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[#E4E4E7]"
              >
                All On
              </button>
              <button
                type="button"
                onClick={() =>
                  setOverlayVisibility({
                    churchWatermark: false,
                    title: false,
                    nowMinistering: false,
                    scripture: false,
                    punchline: false,
                    broll: false,
                    caption: false,
                    text: false,
                    shape: false,
                    points: false,
                  })
                }
                className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-rose-300"
              >
                Clean Video
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
            {(
              [
                ['churchWatermark', 'Institution Tag'],
                ['title', 'Message Title'],
                ['nowMinistering', 'Speaker Tag'],
                ['scripture', 'Scripture Cards'],
                ['points', 'Points Checklists'],
                ['punchline', 'Punchline Cards'],
                ['broll', 'B-Roll Scenes'],
                ['text', 'Text & 3D Titles'],
                ['shape', 'Shapes & Graphics'],
                ['caption', 'Video Captions'],
              ] as Array<[keyof OverlayVisibilitySettings, string]>
            ).map(([key, label]) => {
              const vis = project.settings.overlayVisibility;
              return (
                <label
                  key={key}
                  className="flex items-center gap-2 rounded-lg bg-[#090a0f] border border-white/10 px-2.5 py-2 cursor-pointer text-[#D4D4D8]"
                >
                  <input
                    type="checkbox"
                    checked={vis?.[key] !== false}
                    onChange={(e) => setOverlayVisibility({ [key]: e.target.checked })}
                    className="accent-[#FF6B2B]"
                  />
                  <span className="truncate">{label}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        {/* Theme packs & per-family design defaults */}
        <fieldset className="space-y-4 rounded-xl border border-white/10 p-4">
          <legend className="px-2 font-semibold text-sm text-[#989ab0]">
            Theme Pack and Overlay Design
          </legend>
          <div className="space-y-2">
            <h4 className="text-sm font-semibold text-[#E4E4E7]">Theme</h4>
            <p className="text-xs text-[#8b8ea3]">
              One theme for titles, now ministering, scriptures, quotes and points checklists, always in sync.
              Click a theme to apply it everywhere. Clips you marked &ldquo;keep this design&rdquo; stay as they are;
              layouts and image/video backgrounds you chose are kept. Undo with Ctrl+Z.
            </p>
            <ThemePackGrid value={theme.style} onSelect={(style) => applyThemePack(style)} />
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-[#989ab0]">Theme colour</span>
              <input
                type="color"
                aria-label="Theme colour"
                value={theme.color ?? styleMeta(theme.style).defaultColor}
                onChange={(e) => setThemeColor(e.target.value)}
                className="h-8 w-12 rounded bg-transparent border border-white/15 cursor-pointer"
              />
              <span className="font-mono text-[11px] text-[#b5b8cc]">
                {(theme.color ?? styleMeta(theme.style).defaultColor).toUpperCase()}
              </span>
              {theme.color && (
                <button
                  type="button"
                  onClick={() => setThemeColor(undefined)}
                  className="ml-auto text-[11px] text-[#989ab0] hover:text-white"
                >
                  Use {styleMeta(theme.style).label} colour
                </button>
              )}
            </div>
          </div>
          <p className="text-xs text-[#8b8ea3] pt-2 border-t border-white/10">
            Layout and background per overlay type (the style and colour come from the theme above).
          </p>
          <div className="grid sm:grid-cols-2 gap-5">
            {(['title', 'nowMinistering', 'scripture', 'quote', 'points'] as const).map((family) => {
              const defaults = getDesignDefaults(family, project.settings, projectHasVideo(project));
              const key = FAMILY_SETTINGS_KEY[family];
              const save = (next: OverlayDesignDefaults) => updateSettings({ [key]: next });
              return (
                <div key={family} className="space-y-2">
                  <h4 className="text-sm font-semibold text-[#E4E4E7]">{FAMILY_LABELS[family]}</h4>
                  <OverlayDesignEditor
                    family={family}
                    mode="project"
                    defaults={defaults}
                    autoLayoutActive={defaults.autoLayout !== false}
                    onLayoutChange={(layout) =>
                      save({
                        ...defaults,
                        layout: layout ?? defaults.layout,
                        autoLayout: layout === undefined ? undefined : false,
                      })
                    }
                    onChange={(next) =>
                      save({
                        ...defaults,
                        style: next.style ?? defaults.style,
                        color: next.color,
                        background: next.background ?? defaults.background,
                        lowerThird: next.lowerThird,
                      })
                    }
                    mediaLibrary={project.mediaLibrary ?? []}
                  />
                  {family !== 'scripture' && family !== 'points' && (
                    <p className="text-[11px] text-[#8b8ea3]">
                      The layout applies to new clips. To change existing ones, select one and use
                      &ldquo;Apply this design to all&rdquo; in the Inspector.
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          <div className="space-y-2 pt-2 border-t border-white/10">
            <h4 className="text-sm font-semibold text-[#E4E4E7]">Backdrop behind everything</h4>
            <p className="text-[11px] text-[#8b8ea3]">
              Shows wherever nothing else covers the frame. Pure black by default; exports with
              transparency leave it see-through.
            </p>
            <OverlayBackgroundPicker
              value={project.settings.baseBackground ?? DEFAULT_BASE_BACKGROUND}
              onChange={(next) => updateSettings({ baseBackground: next })}
              mediaLibrary={project.mediaLibrary ?? []}
              fallbackColor="#000000"
              noneHint="Pure black, with nothing on top."
            />
          </div>
        </fieldset>

        {/* Experimental v2 Flag */}
        <fieldset className="space-y-2 rounded-xl border border-white/10 p-4">
          <legend className="px-2 font-semibold text-sm text-[#989ab0]">
            Experimental Features (v2)
          </legend>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={project.settings.flags.enableDeepgramV2}
              onChange={(e) =>
                updateSettings({
                  flags: { ...project.settings.flags, enableDeepgramV2: e.target.checked },
                })
              }
            />
            <span>Enable Deepgram Direct Audio Transcription (v2 Preview)</span>
          </label>
          <label className="block space-y-1 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-[#b5b8cc]">Deepgram API Key (Saved Globally Across Projects)</span>
              {apiKeys.deepgramKey.trim().length > 0 && (
                <span className="text-[11px] text-emerald-300 font-medium">
                  ✓ Saved in browser
                </span>
              )}
            </div>
            <ApiKeyInput
              value={apiKeys.deepgramKey}
              onChange={(v) => void setApiKeys({ deepgramKey: v })}
              placeholder="dg_..."
              label="Deepgram API key"
            />
          </label>
        </fieldset>
      </div>

      <div className="flex justify-end px-6 py-4 border-t border-white/10">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg bg-[#FF6B2B] text-[#090a0f] px-5 py-2 text-sm font-semibold hover:bg-[#FF8552]"
        >
          Save & Close
        </button>
      </div>
    </dialog>
  );
}
