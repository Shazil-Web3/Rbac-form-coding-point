import React, { useEffect, useRef, useState } from 'react';
import { Modal, Input, Alert } from 'antd';
import type { InputRef } from 'antd';

// Convert a YouTube URL (watch, short link, embed, shorts) into an embed URL.
const getYouTubeEmbedUrl = (url: string) => {
  if (!url) return null;
  const regExp = /(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?|shorts)\/|.*[?&]v=)|youtu\.be\/)([^"&?/ ]{11})/;
  const match = url.trim().match(regExp);
  if (!match) return null;
  let start = '';
  try {
    const t = new URL(url.trim()).searchParams.get('t') || new URL(url.trim()).searchParams.get('start');
    const sec = parseInt(t!, 10);
    if (!Number.isNaN(sec)) start = `?start=${sec}`;
  } catch (e) {
    // not a parseable URL, no start time
  }
  return `https://www.youtube.com/embed/${match[1]}${start}`;
};

interface TipTapVideoModalProps {
  open: boolean;
  onCancel: () => void;
  /** Called with the video to put in the page (an embed link or a data/blob URL). */
  onInsert: (video: { src: string; type: string; poster: string | null }) => void;
}

const TipTapVideoModal = ({ open, onCancel, onInsert }: TipTapVideoModalProps) => {
  const [url, setUrl] = useState('');
  const [fileName, setFileName] = useState('');
  const [poster, setPoster] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef<InputRef>(null);

  // Move focus into the URL box once the modal is on screen (the editor keeps focus otherwise
  // and swallows what the user types).
  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(() => {
      if (inputRef.current) inputRef.current.focus();
    }, 150);
    return () => clearTimeout(t);
  }, [open]);

  const embed = getYouTubeEmbedUrl(url);
  const type = embed ? 'youtube' : 'direct';

  const close = () => {
    setUrl('');
    setFileName('');
    setPoster('');
    setError('');
    onCancel();
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      setError('Please select a valid video file (.mp4, .webm, .mov).');
      return;
    }
    setUrl(URL.createObjectURL(file));
    setFileName(file.name);
    setError('');
  };

  const onPosterFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Poster must be an image file.');
      return;
    }
    if (file.size > 1.5 * 1024 * 1024) {
      setError('Poster image is too large (max 1.5 MB).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setPoster(String(reader.result));
      setError('');
    };
    reader.readAsDataURL(file);
  };

  const submit = () => {
    const clean = url.trim();
    if (!clean) {
      setError('Please provide a video link or select a local video file.');
      return;
    }
    onInsert({ src: embed || clean, type, poster: poster.trim() || null });
    close();
  };

  return (
    <Modal
      title="Insert Video"
      open={open}
      onCancel={close}
      onOk={submit}
      okText="Insert Video"
      okButtonProps={{ disabled: !url.trim() }}
      destroyOnClose
      // @ts-expect-error antd's Modal has no autoFocusButton prop (that one belongs to Modal.confirm); it does nothing (kept as it was)
      autoFocusButton={null}
    >
      {error && <Alert type="error" message={error} style={{ marginBottom: 12 }} showIcon />}
      <div style={{ fontWeight: 500, marginBottom: 6 }}>Video link / web URL</div>
      <Input
        ref={inputRef}
        placeholder="Paste a YouTube link, Shorts, or direct .mp4 / .webm link"
        value={url.startsWith('blob:') ? '' : url}
        onChange={(e) => {
          setUrl(e.target.value);
          setFileName('');
          setError('');
        }}
      />
      <div style={{ textAlign: 'center', margin: '12px 0', color: '#6b7280', fontSize: 12 }}>OR</div>
      <div style={{ fontWeight: 500, marginBottom: 6 }}>From your computer</div>
      <input type="file" accept="video/mp4,video/webm,video/ogg,video/quicktime" onChange={onFile} />
      {fileName && <div style={{ color: '#059669', fontSize: 12, marginTop: 6 }}>Selected: {fileName}</div>}
      <div style={{ fontWeight: 500, margin: '16px 0 6px' }}>Poster image (optional)</div>
      <Input
        placeholder="Poster image URL"
        value={poster.startsWith('data:') ? '' : poster}
        onChange={(e) => setPoster(e.target.value)}
      />
      <div style={{ margin: '8px 0 0' }}>
        <input type="file" accept="image/*" onChange={onPosterFile} />
      </div>
      {poster && (
        <img src={poster} alt="Poster preview" style={{ marginTop: 8, maxWidth: '100%', maxHeight: 90, borderRadius: 4 }} />
      )}
      {url.trim() && (
        <div style={{ marginTop: 14, background: '#000', borderRadius: 6, overflow: 'hidden' }}>
          {type === 'youtube' ? (
            <iframe
              src={embed!}
              title="YouTube video preview"
              style={{ width: '100%', height: 190, border: 0 }}
              allowFullScreen
            />
          ) : (
            <video
              src={url.trim()}
              controls
              style={{ width: '100%', maxHeight: 190 }}
              onError={() => setError('Unable to load video preview. Check the file or URL.')}
            />
          )}
        </div>
      )}
    </Modal>
  );
};

export default TipTapVideoModal;
