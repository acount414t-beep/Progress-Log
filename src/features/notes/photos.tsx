import { useEffect, useRef, useState } from 'react';
import { db } from '../../db/db';
import type { DraftPhoto } from '../../db/repo';
import { newId } from '../../lib/ids';
import { processPhoto } from '../../lib/photos';
import { toast, withBusy } from '../../state/ui';
import { useObjectUrl, usePhotoPreview } from '../../ui/hooks';
import { NOTE_PHOTO_MAX } from '../../domain/notes';

/** Full-screen view of the full-size photo. */
function PhotoViewer({ photoId, onClose }: { photoId: string; onClose: () => void }) {
  const [blob, setBlob] = useState<Blob | null>(null);
  useEffect(() => { void db.photos.get(photoId).then((p) => setBlob(p ? p.full : null)); }, [photoId]);
  const url = useObjectUrl(blob);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="site-overlay photo-viewer" onClick={onClose}>
      {url ? <img src={url} alt="Note photo" /> : <div className="busy-box">Loading photo…</div>}
      <div className="photo-viewer-bar"><button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Close</button></div>
    </div>
  );
}

export function StoredThumb({ photoId, index }: { photoId: string; index: number }) {
  const { url } = usePhotoPreview(photoId);
  const [open, setOpen] = useState(false);
  return (
    <div className="note-photo-thumb">
      <button type="button" className="thumb-open" onClick={() => setOpen(true)} aria-label={`Open photo ${index + 1}`}>
        {url && <img src={url} alt={`Note photo ${index + 1}`} />}
      </button>
      {open && <PhotoViewer photoId={photoId} onClose={() => setOpen(false)} />}
    </div>
  );
}

export function StoredThumbs({ ids }: { ids: string[] }) {
  if (!ids.length) return null;
  return <div className="note-photo-thumbs">{ids.map((id, i) => <StoredThumb key={id} photoId={id} index={i} />)}</div>;
}

function DraftThumb({ p, index, onRemove }: { p: DraftPhoto; index: number; onRemove: () => void }) {
  const fresh = useObjectUrl(p.isNew ? p.preview : null);
  const { url: stored } = usePhotoPreview(p.isNew ? '' : p.id);
  const url = p.isNew ? fresh : stored;
  return (
    <div className="note-photo-thumb">
      {url && <img src={url} alt={`Note photo ${index + 1}`} />}
      <button type="button" className="note-photo-x" onClick={onRemove} aria-label="Remove photo">✕</button>
    </div>
  );
}

async function makeDraft(source: Blob, stamped: boolean, name: string): Promise<DraftPhoto> {
  const now = new Date();
  const ready = await processPhoto(source, stamped ? now : null);
  return { id: newId('pho'), isNew: true, full: ready.full, preview: ready.preview, width: ready.width, height: ready.height, takenAt: now.toISOString(), stamped, name };
}

/** Photo picker + camera for the note form. */
export function PhotoPicker({ photos, setPhotos }: { photos: DraftPhoto[]; setPhotos: (fn: (p: DraftPhoto[]) => DraftPhoto[]) => void }) {
  const [menu, setMenu] = useState(false);
  const [camera, setCamera] = useState<MediaStream | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const room = NOTE_PHOTO_MAX - photos.length;

  useEffect(() => {
    if (camera && video.current) {
      video.current.srcObject = camera;
      void video.current.play().catch(() => {});
    }
  }, [camera]);
  useEffect(() => () => { camera?.getTracks().forEach((t) => t.stop()); }, [camera]);

  const addFiles = async (files: FileList | null, stamped: boolean) => {
    const list = [...(files || [])].filter((f) => f.type.startsWith('image/'));
    if (!list.length) { toast('Choose a photo'); return; }
    if (room <= 0) { toast(`A note can have ${NOTE_PHOTO_MAX} photos`); return; }
    const take = list.slice(0, room);
    try {
      const ready = await withBusy(`Preparing ${take.length === 1 ? 'photo' : `${take.length} photos`}…`, async () => {
        const out: DraftPhoto[] = [];
        for (const f of take) out.push(await makeDraft(f, stamped, f.name || 'photo.jpg'));
        return out;
      });
      setPhotos((p) => [...p, ...ready]);
      if (list.length > take.length) toast(`Added ${take.length}. A note can have ${NOTE_PHOTO_MAX} photos`);
    } catch (e) {
      toast((e as Error).message || 'Could not add that photo');
    }
  };

  const stopCamera = () => {
    camera?.getTracks().forEach((t) => t.stop());
    setCamera(null);
  };
  const openCamera = async () => {
    setMenu(false);
    if (room <= 0) { toast(`A note can have ${NOTE_PHOTO_MAX} photos`); return; }
    if (!navigator.mediaDevices?.getUserMedia) { cameraInput.current?.click(); return; }
    try {
      // Ask for the camera's full resolution; the photo is saved at up to 3000 px.
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 } }, audio: false,
      });
      setCamera(stream);
    } catch {
      cameraInput.current?.click();
    }
  };
  const shutter = async () => {
    const v = video.current;
    if (!v || !v.videoWidth) { toast('Camera is not ready'); return; }
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext('2d')!.drawImage(v, 0, 0);
    stopCamera();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.95));
    if (!blob) { toast('Could not take that photo'); return; }
    try {
      const d = await withBusy('Saving photo…', () => makeDraft(blob, true, 'camera.jpg'));
      setPhotos((p) => [...p, d]);
    } catch (e) {
      toast((e as Error).message || 'Could not take that photo');
    }
  };

  return (
    <div className="note-photo-wrap">
      <div className="note-photo-bar">
        <button type="button" className="note-camera-btn" aria-haspopup="true" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M9 4 7.2 6H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-2.2L15 4H9zm3 13.2A4.2 4.2 0 1 1 16.2 13 4.2 4.2 0 0 1 12 17.2zM12 10.4A2.6 2.6 0 1 0 14.6 13 2.6 2.6 0 0 0 12 10.4z" /></svg>
          Add photo
        </button>
        {menu && (
          <div className="note-photo-menu">
            <button type="button" onClick={() => void openCamera()}>Take photo</button>
            <button type="button" onClick={() => { setMenu(false); uploadInput.current?.click(); }}>Upload from library</button>
          </div>
        )}
      </div>
      {photos.length > 0 && (
        <div className="note-photo-thumbs">
          {photos.map((p, i) => <DraftThumb key={p.id} p={p} index={i} onRemove={() => setPhotos((l) => l.filter((x) => x.id !== p.id))} />)}
        </div>
      )}
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" style={{ display: 'none' }}
        onChange={(e) => { void addFiles(e.target.files, true); e.target.value = ''; }} />
      <input ref={uploadInput} type="file" accept="image/*" multiple style={{ display: 'none' }}
        onChange={(e) => { void addFiles(e.target.files, false); e.target.value = ''; }} />
      {camera && (
        <div className="note-camera-overlay">
          <video ref={video} autoPlay playsInline muted />
          <div className="note-camera-actions">
            <button type="button" className="btn btn-ghost" onClick={stopCamera}>Cancel</button>
            <button type="button" className="btn btn-save" onClick={() => void shutter()}>Take photo</button>
          </div>
        </div>
      )}
    </div>
  );
}
