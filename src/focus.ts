// The composer keeps focus: keys and clicks elsewhere hand it back.
export const inputRef: { current: HTMLTextAreaElement | null } = { current: null };
export const focusInput = () => inputRef.current?.focus({ preventScroll: true });
