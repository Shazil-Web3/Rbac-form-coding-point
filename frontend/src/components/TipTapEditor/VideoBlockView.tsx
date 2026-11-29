import React, { useRef, useState } from 'react';
import { NodeViewWrapper } from '@tiptap/react';
import type { NodeViewProps } from '@tiptap/react';
import { AlignLeft, AlignCenter, AlignRight, Image as ImageIcon, ImageOff, Play, Trash2 } from 'lucide-react';
import { toastAlert } from '../../utils/alerts';

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const MIN_W = 140;
const MIN_H = 90;
const MAX_POSTER_BYTES = 1.5 * 1024 * 1024;

const readFileAsDataUrl = (file: File) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const VideoBlockView = ({ node, selected, updateAttributes, deleteNode, editor }: NodeViewProps) => {
  const { src, type, poster, width, height, align } = node.attrs;
  const figureRef = useRef<HTMLElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const sizeRef = useRef<{ w: number; h: number } | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null); // live size while dragging
  const [playing, setPlaying] = useState(false); // YouTube poster -> player
  const editable = editor.isEditable;

  const w = size ? size.w : width;
  const h = size ? size.h : height;

  const startResize = (e: React.MouseEvent, dir: string) => {
    e.preventDefault();
    e.stopPropagation();
    const el = figureRef.current;
    if (!el) return;
    // The page may be zoomed with CSS; convert screen pixels back to layout pixels.
    const scale = el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1;
    const start = { x: e.clientX, y: e.clientY, w: el.offsetWidth, h: el.offsetHeight };
    const ratio = start.w / start.h || 16 / 9;
    const maxW = el.parentElement ? el.parentElement.clientWidth : 2000;

    const onMove = (ev: MouseEvent) => {
      const dx = (ev.clientX - start.x) / scale;
      const dy = (ev.clientY - start.y) / scale;
      let nw = start.w;
      let nh = start.h;
      if (dir.includes('e')) nw = start.w + dx;
      if (dir.includes('w')) nw = start.w - dx;
      if (dir.includes('s')) nh = start.h + dy;
      if (dir.includes('n')) nh = start.h - dy;
      if (dir.length === 2) nh = nw / ratio; // corners keep the aspect ratio
      nw = Math.min(maxW, Math.max(MIN_W, nw));
      nh = Math.max(MIN_H, nh);
      sizeRef.current = { w: Math.round(nw), h: Math.round(nh) };
      setSize(sizeRef.current);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (sizeRef.current) updateAttributes({ width: sizeRef.current.w, height: sizeRef.current.h });
      sizeRef.current = null;
      setSize(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const setPosterFromUrl = () => {
    const url = window.prompt('Poster image URL', poster && !poster.startsWith('data:') ? poster : '');
    if (url === null) return;
    updateAttributes({ poster: url.trim() || null });
    setPlaying(false);
  };

  const onPosterFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toastAlert('Please choose an image file for the poster.', 'warning');
      return;
    }
    if (file.size > MAX_POSTER_BYTES) {
      toastAlert('Poster image is too large (max 1.5 MB).', 'warning');
      return;
    }
    updateAttributes({ poster: await readFileAsDataUrl(file) });
    setPlaying(false);
  };

  const showPosterOverlay = type === 'youtube' && poster && !playing;
  const embedSrc = type === 'youtube' && playing ? `${src}${src.includes('?') ? '&' : '?'}autoplay=1` : src;

  return (
    <NodeViewWrapper
      as="figure"
      ref={figureRef}
      className={`video-block tt-video-block${selected ? ' selected' : ''}${size ? ' resizing' : ''}`}
      data-type="video"
      data-align={align}
      style={{ width: w, height: h }}
    >
      <div className="video-wrapper">
        {type === 'youtube' ? (
          showPosterOverlay ? (
            <button type="button" className="tt-video-poster" style={{ backgroundImage: `url("${poster}")` }} onClick={() => setPlaying(true)} aria-label="Play video">
              <span className="tt-video-play"><Play size={28} /></span>
            </button>
          ) : (
            <iframe src={embedSrc} title="Embedded Video Player" frameBorder="0" allowFullScreen allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" />
          )
        ) : (
          <video src={src} poster={poster || undefined} controls playsInline preload="metadata" />
        )}
        {/* First click selects the block; once selected the player itself is usable. */}
        {!selected && <div className="tt-video-shield" data-drag-handle />}
      </div>

      {editable && selected && (
        <>
          {HANDLES.map((dir) => (
            <span key={dir} className="video-resize-handle" data-resize={dir} onMouseDown={(e) => startResize(e, dir)} />
          ))}
          <div className="tt-video-tools" contentEditable={false} onMouseDown={(e) => e.preventDefault()}>
            <button type="button" title="Align left" className={align === 'left' ? 'is-active' : ''} onClick={() => updateAttributes({ align: 'left' })}><AlignLeft size={16} /></button>
            <button type="button" title="Align center" className={align === 'center' ? 'is-active' : ''} onClick={() => updateAttributes({ align: 'center' })}><AlignCenter size={16} /></button>
            <button type="button" title="Align right" className={align === 'right' ? 'is-active' : ''} onClick={() => updateAttributes({ align: 'right' })}><AlignRight size={16} /></button>
            <span className="tt-video-sep" />
            <button type="button" title="Poster image from file" onClick={() => fileRef.current && fileRef.current.click()}><ImageIcon size={16} /></button>
            <button type="button" title="Poster image from URL" className="tt-video-url" onClick={setPosterFromUrl}>URL</button>
            {poster && (
              <button type="button" title="Remove poster" onClick={() => { updateAttributes({ poster: null }); setPlaying(false); }}><ImageOff size={16} /></button>
            )}
            <span className="tt-video-sep" />
            <button type="button" title="Delete video" onClick={() => deleteNode()}><Trash2 size={16} /></button>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={onPosterFile} />
          </div>
        </>
      )}
    </NodeViewWrapper>
  );
};

export default VideoBlockView;
