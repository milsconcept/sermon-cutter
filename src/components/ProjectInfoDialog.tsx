import { useRef } from 'react';
import {
  Check,
  Film,
  Image as ImageIcon,
  Pencil,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useDialogLightDismiss } from '../hooks/useDialogLightDismiss';
import { formatTimecode } from '../lib/timeMap';
import { useProjectStore } from '../store/useProjectStore';

interface ProjectInfoDialogProps {
  open: boolean;
  onClose: () => void;
}

export function ProjectInfoDialog({ open, onClose }: ProjectInfoDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const project = useProjectStore((s) => s.project);
  const setProjectName = useProjectStore((s) => s.setProjectName);
  const updateMeta = useProjectStore((s) => s.updateMeta);
  const updateBrand = useProjectStore((s) => s.updateBrand);
  const importSpeakerMedia = useProjectStore((s) => s.importSpeakerMedia);
  const clearSpeakerMedia = useProjectStore((s) => s.clearSpeakerMedia);
  const syncCardsToProjectDetails = useProjectStore((s) => s.syncCardsToProjectDetails);
  const setSpeakerPhotoFile = useProjectStore((s) => s.setSpeakerPhotoFile);
  const setSpeakerPhotoRef = useProjectStore((s) => s.setSpeakerPhotoRef);
  const mediaObjectUrls = useProjectStore((s) => s.mediaObjectUrls);

  // Closing (Done, X, Esc or clicking outside) makes sure every card shows these details
  const close = () => {
    syncCardsToProjectDetails();
    onClose();
  };
  useDialogLightDismiss(dialogRef, open, close);

  const backdropLibraryCandidates = (project.mediaLibrary ?? []).filter(
    (item) => item.kind === 'video' || item.kind === 'image',
  );
  const activeBackdropRef = project.meta.speakerMedia?.blobRef;
  const photoRef = project.settings.speakerPhotoBlobRef;
  const photoUrl = photoRef ? mediaObjectUrls[photoRef] : undefined;
  const photoName =
    (project.mediaLibrary ?? []).find((m) => m.blobRef === photoRef)?.name ??
    (photoRef && photoRef === activeBackdropRef ? project.meta.speakerMedia?.name : undefined);
  const libraryImages = (project.mediaLibrary ?? []).filter((m) => m.kind === 'image');
  const backdropIsUnusedImage =
    project.meta.speakerMedia?.mediaType === 'image' && activeBackdropRef !== photoRef;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="project-info-title"
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        close();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="w-full max-w-lg bg-[#12141e] text-[#f4f2eb] border border-white/15 rounded-2xl shadow-2xl open:flex open:flex-col overflow-hidden max-h-[88vh]"
      style={{ overflow: 'hidden' }}
    >
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-2">
          <Pencil className="w-4 h-4 text-[#FF6B2B]" aria-hidden="true" />
          <div>
            <h1 id="project-info-title" className="text-sm font-semibold">
              Edit Project Details &amp; Backdrop
            </h1>
            <p className="text-[11px] text-[#989ab0]">
              Title, church and speaker name update every title and Now Ministering card.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            dialogRef.current?.close();
            onClose();
          }}
          aria-label="Close project details dialog"
          className="p-2 rounded-lg text-[#989ab0] hover:text-white hover:bg-white/10"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0 sc-scroll text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-[#A1A1AA]">Project Name</span>
            <input
              type="text"
              value={project.name}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="Untitled Sermon"
              className="w-full rounded-lg bg-[#16161A] border border-white/15 px-3 py-1.5 text-xs text-white focus:border-[#FF6B2B] focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-[#A1A1AA]">Church / Brand</span>
            <input
              type="text"
              value={project.meta.brand.churchName}
              onChange={(e) => updateBrand({ churchName: e.target.value })}
              placeholder="Church or Ministry Name"
              className="w-full rounded-lg bg-[#16161A] border border-white/15 px-3 py-1.5 text-xs text-white focus:border-[#FF6B2B] focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-[#A1A1AA]">Sermon Title</span>
            <input
              type="text"
              value={project.meta.title}
              onChange={(e) => updateMeta({ title: e.target.value })}
              placeholder="Message Title"
              className="w-full rounded-lg bg-[#16161A] border border-white/15 px-3 py-1.5 text-xs text-white focus:border-[#FF6B2B] focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-[#A1A1AA]">Speaker Name</span>
            <input
              type="text"
              value={project.meta.speakerName}
              onChange={(e) => updateMeta({ speakerName: e.target.value })}
              placeholder="Speaker Name"
              className="w-full rounded-lg bg-[#16161A] border border-white/15 px-3 py-1.5 text-xs text-white focus:border-[#FF6B2B] focus:outline-none"
            />
          </label>
        </div>

        {/* Speaker photo for Now Ministering cards */}
        <div className="rounded-xl border border-white/10 bg-[#0B0B0D] p-3.5 space-y-2.5">
          <div className="flex items-center gap-3">
            <div className="w-14 h-14 rounded-full overflow-hidden bg-[#16161A] border border-white/15 shrink-0 flex items-center justify-center">
              {photoUrl ? (
                <img src={photoUrl} alt="Speaker photo" className="w-full h-full object-cover" />
              ) : (
                <ImageIcon className="w-5 h-5 text-[#71717A]" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <span className="font-semibold text-xs text-[#F4F4F5] block">Speaker Photo</span>
              <span className="text-[11px] text-[#71717A] block truncate">
                {photoRef
                  ? `Used on every Now Ministering card: ${photoName ?? 'photo'}`
                  : 'None yet: Now Ministering cards show initials'}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF6B2B] hover:bg-[#FF8149] px-2.5 py-1.5 text-[11px] font-semibold text-[#09090B] cursor-pointer">
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{photoRef ? 'Upload New Photo' : 'Upload Photo'}</span>
              <input
                type="file"
                accept="image/*"
                aria-label="Upload speaker photo"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.currentTarget.value = '';
                  if (f) void setSpeakerPhotoFile(f);
                }}
              />
            </label>
            {backdropIsUnusedImage && activeBackdropRef && (
              <button
                type="button"
                onClick={() => setSpeakerPhotoRef(activeBackdropRef)}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 hover:border-white/30 px-2.5 py-1.5 text-[11px] text-[#E4E4E7]"
              >
                <ImageIcon className="w-3 h-3" aria-hidden="true" />
                Use backdrop picture
              </button>
            )}
            {photoRef && (
              <button
                type="button"
                onClick={() => setSpeakerPhotoRef(undefined)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 px-2.5 py-1.5 text-[11px] text-rose-200"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                Remove
              </button>
            )}
          </div>
          {libraryImages.length > 0 && (
            <select
              aria-label="Speaker photo from Media Library"
              value={libraryImages.some((m) => m.blobRef === photoRef) ? photoRef : ''}
              onChange={(e) => e.target.value && setSpeakerPhotoRef(e.target.value)}
              className="w-full rounded-lg bg-[#16161A] border border-white/15 px-3 py-1.5 text-xs text-white focus:border-[#FF6B2B] focus:outline-none"
            >
              <option value="">Or pick an image from the Media Library…</option>
              {libraryImages.map((m) => (
                <option key={m.id} value={m.blobRef}>
                  {m.name}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Backdrop Image / Video Selector */}
        <div className="rounded-xl border border-white/10 bg-[#0B0B0D] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-xs text-[#F4F4F5] block">Stage Backdrop</span>
              <span className="text-[11px] text-[#71717A] block truncate max-w-[280px]">
                {project.meta.speakerMedia
                  ? `Active: ${project.meta.speakerMedia.name}`
                  : 'None (default studio ambient backdrop)'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF6B2B] hover:bg-[#FF8149] px-2.5 py-1.5 text-[11px] font-semibold text-[#09090B] cursor-pointer">
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{project.meta.speakerMedia ? 'Upload New' : 'Select Backdrop'}</span>
                <input
                  type="file"
                  accept="image/*,video/mp4,video/webm,video/quicktime"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.currentTarget.value = '';
                    if (f) void importSpeakerMedia(f);
                  }}
                />
              </label>
              {project.meta.speakerMedia && (
                <button
                  type="button"
                  onClick={() => void clearSpeakerMedia()}
                  title="Remove backdrop"
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 px-2.5 py-1.5 text-[11px] text-rose-200"
                >
                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                  Clear
                </button>
              )}
            </div>
          </div>

          {backdropLibraryCandidates.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-white/10">
              <span className="text-[10px] font-medium text-[#A1A1AA] block">
                Or select from Media Library:
              </span>
              <div className="grid grid-cols-1 gap-1.5 max-h-36 overflow-y-auto sc-scroll pr-1">
                {backdropLibraryCandidates.map((item) => {
                  const isActive = activeBackdropRef === item.blobRef;
                  const Icon = item.kind === 'video' ? Film : ImageIcon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() =>
                        updateMeta({
                          speakerMedia: {
                            blobRef: item.blobRef,
                            mediaType: item.kind === 'video' ? 'video' : 'image',
                            name: item.name,
                          },
                        })
                      }
                      className={`w-full flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                        isActive
                          ? 'border-[#FF6B2B] bg-[#FF6B2B]/15 text-[#FFD4BD]'
                          : 'border-white/10 bg-[#16161A] text-zinc-200 hover:bg-white/10'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <Icon className="w-3.5 h-3.5 text-[#FF8C5A] shrink-0" aria-hidden="true" />
                        <span className="truncate text-[11px] font-medium">{item.name}</span>
                      </span>
                      <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-mono text-zinc-400">
                        {item.kind === 'image' ? 'Image' : formatTimecode(item.durationSec)}
                        {isActive && <Check className="w-3.5 h-3.5 text-[#FF6B2B]" aria-hidden="true" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="px-5 py-3 border-t border-white/10 flex items-center justify-end gap-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            dialogRef.current?.close();
            onClose();
          }}
          className="rounded-lg bg-[#FF6B2B] hover:bg-[#FF8149] px-4 py-1.5 text-xs font-semibold text-[#09090B]"
        >
          Done
        </button>
      </div>
    </dialog>
  );
}
