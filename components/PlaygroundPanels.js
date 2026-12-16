import { Gauge, SlidersHorizontal } from 'lucide-react';
import { cn } from './lib/cn.js';
import { formatTokens } from '../lib/api.js';
import { chatPerformance, replySpeed } from '../lib/chatStats.js';

const label = 'font-mono text-[11px] uppercase tracking-[0.08em] text-ink-muted';
const field = 'border px-2 text-xs text-ink placeholder:text-ink-faint bg-[#070707] border-line-2 hover:border-ink-faint focus:outline-none focus:border-ink-2 transition-colors';

const formatMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`);
const formatSpeed = (v) => (v == null ? '—' : `${v >= 100 ? Math.round(v) : v.toFixed(1)} tok/s`);

/** Slider plus number box. An empty value means "use the model's default". */
function Param({ name, hint, value, onChange, min, max, step, sliderMin = min, sliderStep = step, sliderDefault }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className={label}>{name}</span>
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Default"
          aria-label={name}
          className={cn(field, 'h-[28px] w-[84px] text-right font-mono')}
        />
      </div>
      <input
        type="range"
        min={sliderMin}
        max={max}
        step={sliderStep}
        value={value === '' ? sliderDefault : value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={`${name} slider`}
        className={cn('mt-2 block w-full accent-white', value === '' && 'opacity-40')}
      />
      <p className="mt-1 text-[11px] leading-snug text-ink-faint">{hint}</p>
    </div>
  );
}

/** What is sent with each message: `params` is { system, temperature, topP, maxTokens }. */
export function ParametersPanel({ params, onChange, onReset, changed, open, onToggle }) {
  const set = (key) => (value) => onChange({ ...params, [key]: value });
  return (
    <div className="border-t border-line-2 pt-4">
      <div className="flex items-center justify-between">
        <button type="button" onClick={onToggle} aria-expanded={open} className={cn(label, 'flex items-center gap-1.5 hover:text-ink')}>
          <SlidersHorizontal className="h-3.5 w-3.5" /> Parameters {open ? '−' : '+'}
        </button>
        {open && changed && (
          <button type="button" onClick={onReset} className={cn(label, 'hover:text-ink')}>Reset</button>
        )}
      </div>
      {open && (
        <div className="mt-3 space-y-4">
          <Param name="Temperature" hint="Low gives focused, repeatable answers. High gives more varied ones." value={params.temperature} onChange={set('temperature')} min={0} max={2} step={0.1} sliderDefault={1} />
          <Param name="Top P" hint="Limits answers to the likeliest words. Change this or temperature, not both." value={params.topP} onChange={set('topP')} min={0.05} max={1} step={0.05} sliderDefault={1} />
          <Param name="Max tokens" hint="Longest reply allowed. A reply that reaches it is cut off." value={params.maxTokens} onChange={set('maxTokens')} min={1} max={32000} step={1} sliderMin={0} sliderStep={256} sliderDefault={1024} />
          <label className="block">
            <span className={label}>System prompt</span>
            <textarea value={params.system} onChange={(e) => set('system')(e.target.value)} rows={3} maxLength={8000} placeholder="Optional instructions for the AI" className={cn(field, 'mt-1.5 block w-full py-2 resize-y')} />
          </label>
        </div>
      )}
    </div>
  );
}

function Stat({ name, value, title }) {
  return (
    <div className="border border-line-2 bg-[#070707] px-2.5 py-2" title={title}>
      <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-faint">{name}</div>
      <div className="mt-0.5 font-mono text-sm text-ink">{value}</div>
    </div>
  );
}

/** Speed and size of the latest reply, with averages for this chat. */
export function PerformancePanel({ messages, formatUsd }) {
  const p = chatPerformance(messages);
  const m = p.last;
  return (
    <div className="border-t border-line-2 pt-4">
      <span className={cn(label, 'flex items-center gap-1.5')}><Gauge className="h-3.5 w-3.5" /> Performance</span>
      {!m ? (
        <p className="mt-2 text-xs leading-snug text-ink-faint">Send a message to see how fast the AI replies and what it costs.</p>
      ) : (
        <>
          <p className="mt-2 truncate font-mono text-[10.5px] text-ink-faint">Last reply · {m.model}</p>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
            <Stat name="Response time" value={formatMs(m.latencyMs)} title="From sending the message to the end of the reply" />
            <Stat name="Speed" value={formatSpeed(replySpeed(m))} title="Output tokens divided by response time" />
            {m.ttftMs != null && <Stat name="First word" value={formatMs(m.ttftMs)} title="Wait before the reply started to appear" />}
            <Stat name="Output" value={m.usage ? `${formatTokens(m.usage.outputTokens)} tok` : '—'} title="Tokens written by the AI" />
            <Stat name="Cost" value={m.cost?.usd != null ? formatUsd(m.cost.usd) : '—'} />
          </div>
        </>
      )}
      {(p.replies > 1 || p.failed > 0) && (
        <div className="mt-2 space-y-0.5 font-mono text-[10.5px] text-ink-faint">
          {p.replies > 1 && <div>Average: <span className="text-ink-muted">{formatMs(p.avgLatencyMs)} · {formatSpeed(p.avgSpeed)}</span></div>}
          <div>This chat: <span className="text-ink-muted">{p.replies} answered</span>{p.failed > 0 && <span className="text-rose-400"> · {p.failed} failed</span>}</div>
        </div>
      )}
    </div>
  );
}
