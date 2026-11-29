import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import VideoBlockView from './VideoBlockView';

export const DEFAULT_VIDEO_WIDTH = 560;
export const DEFAULT_VIDEO_HEIGHT = 315;

const px = (value: unknown) => {
  const n = parseInt(String(value), 10);
  return Number.isFinite(n) ? n : null;
};

/**
 * Block-level video (YouTube embed or direct file) with an optional poster image, resizable and
 * alignable. Saved HTML matches the old editor's markup:
 *   <figure class="video-block" data-type="video" data-align="center" style="width:560px;height:315px">
 *     <div class="video-wrapper"><iframe|video/></div>
 *   </figure>
 * so the old editor still renders it.
 */
const VideoBlock = Node.create({
  name: 'videoBlock',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  // All attributes are written by renderHTML below, so none are rendered automatically on <figure>.
  addAttributes() {
    return {
      src: { default: null, rendered: false },
      type: { default: 'direct', rendered: false }, // 'youtube' | 'direct'
      poster: { default: null, rendered: false },
      width: { default: DEFAULT_VIDEO_WIDTH, rendered: false },
      height: { default: DEFAULT_VIDEO_HEIGHT, rendered: false },
      align: { default: 'center', rendered: false } // 'left' | 'center' | 'right'
    };
  },

  parseHTML() {
    return [
      {
        tag: 'figure.video-block',
        getAttrs: (el) => {
          const iframe = el.querySelector('iframe');
          const video = el.querySelector('video');
          const src = (iframe && iframe.getAttribute('src')) || (video && video.getAttribute('src'));
          if (!src) return false;
          return {
            src,
            type: iframe ? 'youtube' : 'direct',
            poster: (video && video.getAttribute('poster')) || el.getAttribute('data-poster') || null,
            width: px(el.style.width) || DEFAULT_VIDEO_WIDTH,
            height: px(el.style.height) || DEFAULT_VIDEO_HEIGHT,
            align: el.getAttribute('data-align') || 'center'
          };
        }
      },
      // first version of this node (before it matched the old markup)
      {
        tag: 'div[data-video-block]',
        getAttrs: (el) => ({ src: el.getAttribute('data-src'), type: el.getAttribute('data-type') || 'direct' })
      }
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const { src, type, poster, width, height, align } = node.attrs;
    const figure = mergeAttributes(HTMLAttributes, {
      class: 'video-block',
      'data-type': 'video',
      'data-align': align,
      style: `width: ${width}px; height: ${height}px;`
    });
    if (poster) figure['data-poster'] = poster;

    const media =
      type === 'youtube'
        ? [
            'iframe',
            {
              src,
              title: 'Embedded Video Player',
              frameborder: '0',
              allowfullscreen: 'true',
              allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture'
            }
          ]
        : ['video', { src, controls: 'true', playsinline: 'true', preload: 'metadata', ...(poster ? { poster } : {}) }];

    return ['figure', figure, ['div', { class: 'video-wrapper' }, media]];
  },

  addNodeView() {
    return ReactNodeViewRenderer(VideoBlockView);
  },

  addCommands() {
    return {
      setVideo:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs })
    };
  }
});

export default VideoBlock;
