import { useEffect, useRef } from 'react';
import { S, label, sendText } from '../store';
import { LS } from '../ls';
import { inputRef } from '../focus';

// Enter sends, Shift+Enter breaks the line, Tab takes the suggested prompt; the draft is kept per tab.
export function Composer() {
  const ref = useRef<HTMLTextAreaElement>(null);
  const mode = useRef(S.mode);
  const grow = () => { const i = ref.current!; i.style.height = 'auto'; i.style.height = Math.min(i.scrollHeight, 240) + 'px'; };
  useEffect(() => {
    inputRef.current = ref.current;
    const i = ref.current!;
    i.value = LS.get('draft.' + S.mode, ''); grow(); i.focus();
    return () => { inputRef.current = null; };
  }, []);
  useEffect(() => {
    if (mode.current === S.mode) return;
    const i = ref.current!;
    LS.set('draft.' + mode.current, i.value);
    mode.current = S.mode;
    i.value = LS.get('draft.' + S.mode, ''); grow();
  });
  const send = () => {
    const i = ref.current!, v = i.value;
    if (!v.trim()) return;
    i.value = ''; LS.del('draft.' + S.mode); grow();
    sendText(v);
  };
  const sug = S.suggestions[S.mode];
  return (
    <div id="composer">
      <textarea id="input" ref={ref} rows={1} placeholder={sug ? `${sug}  ·  Tab` : `Message ${label(S.mode)}`} spellCheck
        onInput={() => { grow(); LS.set('draft.' + S.mode, ref.current!.value); }}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
          else if (e.key === 'Tab' && !e.ctrlKey && !ref.current!.value && sug) { e.preventDefault(); ref.current!.value = sug; grow(); }
        }} />
    </div>
  );
}
