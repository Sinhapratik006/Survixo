import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Eye, Monitor, Smartphone, X } from 'lucide-react';
import { cn } from './lib/cn.js';

/** Copy text to the clipboard, with a fallback for browsers without the async API. */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function CopyButton({ text, label = 'Copy', className }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return undefined;
    const t = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button
      type="button"
      onClick={async () => setDone(await copyText(typeof text === 'function' ? text() : text))}
      className={cn('inline-flex items-center gap-1 font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-faint hover:text-ink transition-colors', className)}
      title={label}
    >
      {done ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
      {done ? 'Copied' : label}
    </button>
  );
}

/** Split a reply into plain text and fenced code blocks (```lang … ```). An unclosed fence runs to the end. */
export function parseBlocks(text) {
  const blocks = [];
  const re = /```([\w+#.-]*)[^\n]*\n([\s\S]*?)(?:```|$)/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) blocks.push({ type: 'text', text: text.slice(last, m.index) });
    blocks.push({ type: 'code', lang: (m[1] || '').toLowerCase(), code: m[2].replace(/\n$/, '') });
    last = re.lastIndex;
    if (m[0].length === 0) break;
  }
  if (last < text.length) blocks.push({ type: 'text', text: text.slice(last) });
  return blocks.filter((b) => b.type === 'code' || b.text.trim());
}

const HTML_LANGS = ['html', 'htm', 'xhtml', 'svg', 'xml'];
const CSS_LANGS = ['css'];
const JS_LANGS = ['js', 'javascript', 'jsx', 'mjs'];

const looksLikeHtml = (b) => b.type === 'code' && (HTML_LANGS.includes(b.lang) || (!b.lang && /^\s*(<!doctype html|<html|<svg|<body|<div)/i.test(b.code)));

/**
 * A full page for the preview frame. An HTML block is combined with the CSS and
 * JavaScript blocks from the same reply, so a site split across several blocks
 * still renders as one page.
 */
export function buildPreviewDoc(html, blocks) {
  const css = blocks.filter((b) => b.type === 'code' && CSS_LANGS.includes(b.lang)).map((b) => b.code).join('\n\n');
  const js = blocks.filter((b) => b.type === 'code' && JS_LANGS.includes(b.lang)).map((b) => b.code).join('\n;\n');
  const style = css ? `<style>\n${css}\n</style>` : '';
  const script = js ? `<script>\n${js.replace(/<\/script/gi, '<\\/script')}\n</script>` : '';
  if (/<html[\s>]/i.test(html)) {
    let doc = html;
    if (style) doc = /<\/head>/i.test(doc) ? doc.replace(/<\/head>/i, `${style}</head>`) : doc.replace(/<html[^>]*>/i, (t) => `${t}<head>${style}</head>`);
    if (script) doc = /<\/body>/i.test(doc) ? doc.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${script}</body>`) : `${doc}${script}`;
    return doc;
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${style}</head><body>${html}${script}</body></html>`;
}

/**
 * Website preview. The frame is sandboxed without allow-same-origin, so the
 * generated page runs in an opaque origin: it can't read this site's cookies
 * or call the API as the signed-in user.
 */
export function PreviewModal({ doc, onClose }) {
  const [width, setWidth] = useState('desktop');
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);
  const download = () => {
    const url = URL.createObjectURL(new Blob([doc], { type: 'text/html' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'preview.html';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-black/80 p-0 sm:p-6" role="dialog" aria-modal="true" aria-label="Website preview" onClick={onClose}>
      <div className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col border border-line-2 bg-[#0a0a0a]" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-2 px-3 py-2">
          <span className="hidden sm:inline font-mono text-[11px] uppercase tracking-[0.08em] text-ink-muted">Preview</span>
          <div className="flex border border-line-2">
            {[
              ['desktop', Monitor, 'Desktop width'],
              ['mobile', Smartphone, 'Phone width'],
            ].map(([id, Icon, title]) => (
              <button key={id} type="button" title={title} onClick={() => setWidth(id)} className={cn('px-2 py-1', width === id ? 'bg-ink text-[#0a0a0a]' : 'text-ink-muted hover:text-ink')}>
                <Icon className="h-3.5 w-3.5" />
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-3 sm:gap-4">
            <CopyButton text={doc} label="Copy HTML" />
            <button type="button" onClick={download} className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-faint hover:text-ink">
              <Download className="h-3 w-3" /> Download
            </button>
            <button type="button" onClick={onClose} className="-m-1.5 p-1.5 text-ink-faint hover:text-ink" aria-label="Close preview">
              <X className="h-5 w-5 sm:h-4 sm:w-4" />
            </button>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-[#1a1a1a] p-0 sm:p-2">
          <iframe
            title="Website preview"
            srcDoc={doc}
            sandbox="allow-scripts allow-forms allow-modals allow-popups"
            referrerPolicy="no-referrer"
            className={cn('h-full min-h-[60vh] max-w-full bg-white', width === 'mobile' ? 'w-[390px]' : 'w-full')}
          />
        </div>
      </div>
    </div>
  );
}

function CodeBlock({ block, onPreview }) {
  return (
    <div className="my-2 min-w-0 max-w-full border border-line-2 bg-[#070707]">
      <div className="flex items-center justify-between gap-3 border-b border-line-2 px-3 py-1.5">
        <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-faint">{block.lang || 'code'}</span>
        <div className="flex items-center gap-3 sm:gap-4">
          {onPreview && (
            <button type="button" onClick={onPreview} className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase tracking-[0.06em] text-emerald-400 hover:text-emerald-300">
              <Eye className="h-3 w-3" /> Preview
            </button>
          )}
          <CopyButton text={block.code} />
        </div>
      </div>
      <pre className="max-w-full overflow-x-auto px-3 py-2.5 font-mono text-[12px] sm:text-[12.5px] leading-relaxed text-ink-2">
        <code>{block.code}</code>
      </pre>
    </div>
  );
}

/** A model reply: text, code blocks with Copy, and Preview for web pages. */
export function MessageContent({ text, onPreview }) {
  const blocks = useMemo(() => parseBlocks(text || ''), [text]);
  // A reply that is a bare HTML page (no fences) can be previewed too.
  const bareHtml = blocks.length === 1 && blocks[0].type === 'text' && /^\s*(<!doctype html|<html[\s>])/i.test(blocks[0].text);
  if (bareHtml) {
    return <CodeBlock block={{ type: 'code', lang: 'html', code: blocks[0].text.trim() }} onPreview={() => onPreview(buildPreviewDoc(blocks[0].text, []))} />;
  }
  return (
    <div className="min-w-0 max-w-full text-sm leading-relaxed text-ink-2 break-words">
      {blocks.map((b, i) =>
        b.type === 'code' ? (
          <CodeBlock key={i} block={b} onPreview={looksLikeHtml(b) ? () => onPreview(buildPreviewDoc(b.code, blocks)) : undefined} />
        ) : (
          <div key={i} className="whitespace-pre-wrap">
            {b.text.replace(/^\n+|\n+$/g, '')}
          </div>
        ),
      )}
    </div>
  );
}

const imageSrc = (img) => (img.b64 ? `data:${img.mime || 'image/png'};base64,${img.b64}` : img.url);

function saveFile(href, name) {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  a.rel = 'noopener';
  a.click();
}

export function ImageResult({ images }) {
  const [copied, setCopied] = useState(-1);
  const copyImage = async (img, i) => {
    try {
      const blob = await (await fetch(imageSrc(img))).blob();
      const png = blob.type === 'image/png' ? blob : await toPng(blob);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      setCopied(i);
      setTimeout(() => setCopied(-1), 1500);
    } catch {
      // Clipboard images aren't supported here (or the image is hosted elsewhere): copy its link.
      if (await copyText(img.url || imageSrc(img))) setCopied(i);
    }
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {images.map((img, i) => (
        <figure key={i} className="border border-line-2 bg-[#070707]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageSrc(img)} alt={`Generated image ${i + 1}`} className="block w-full h-auto" />
          <figcaption className="flex items-center justify-end gap-4 border-t border-line-2 px-3 py-1.5">
            <button type="button" onClick={() => copyImage(img, i)} className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-faint hover:text-ink">
              {copied === i ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />} {copied === i ? 'Copied' : 'Copy'}
            </button>
            <button type="button" onClick={() => saveFile(imageSrc(img), `image-${i + 1}.${(img.mime || 'image/png').split('/')[1] || 'png'}`)} className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-faint hover:text-ink">
              <Download className="h-3 w-3" /> Download
            </button>
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

/** Browsers only accept PNG on the clipboard: re-encode other formats through a canvas. */
async function toPng(blob) {
  const bmp = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  canvas.getContext('2d').drawImage(bmp, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/png'));
}

export function VideoResult({ video }) {
  if (video.url) {
    return (
      <div className="border border-line-2 bg-[#070707]">
        <video src={video.url} controls playsInline className="block w-full max-h-[60vh] bg-black" />
        <div className="flex justify-end border-t border-line-2 px-3 py-1.5">
          <button type="button" onClick={() => saveFile(video.url, 'video.mp4')} className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-faint hover:text-ink">
            <Download className="h-3 w-3" /> Download
          </button>
        </div>
      </div>
    );
  }
  const pct = Number(video.progress);
  return (
    <div className="border border-line-2 bg-[#070707] px-3.5 py-3 font-mono text-xs text-ink-muted">
      <div>{video.status === 'queued' ? 'Queued…' : video.status === 'done' ? 'Downloading video…' : 'Generating video…'} {Number.isFinite(pct) && pct > 0 ? `${Math.round(pct)}%` : ''}</div>
      <div className="mt-2 h-1 bg-line-2">
        <div className="h-1 bg-emerald-400 transition-all" style={{ width: `${Number.isFinite(pct) ? Math.max(4, pct) : 4}%` }} />
      </div>
      <div className="mt-2 text-[10.5px] text-ink-faint">Videos usually take one to a few minutes. You can keep this page open.</div>
    </div>
  );
}
