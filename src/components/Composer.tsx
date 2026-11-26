// The prompt box used on the home page and for follow-ups: auto-growing text,
// a few chips on the left, model/effort picker, dictation and a round send button.
import { useEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Icon } from "./Icon";
import { useDictation } from "../dictation";
import { spring } from "./ui";

export function Composer({
  value,
  onChange,
  onSubmit,
  placeholder,
  disabled,
  busy,
  left,
  right,
  autoFocus,
  big,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  placeholder: string;
  disabled?: boolean;
  busy?: boolean;
  left?: ReactNode;
  right?: ReactNode;
  autoFocus?: boolean;
  big?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const dict = useDictation(ref, value, onChange);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  // Grow with the text.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, big ? 360 : 220)}px`;
  }, [value, big]);

  const can = !!value.trim() && !disabled && !busy;
  return (
    <motion.div className={`composer2 ${big ? "big" : ""} ${dict.listening ? "listening" : ""}`} layout transition={spring}>
      <textarea
        ref={ref}
        rows={big ? 3 : 1}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            if (can) onSubmit();
          }
        }}
      />
      <div className="composer2-bar">
        <div className="composer2-left">{left}</div>
        <div className="composer2-right">
          {right}
          <button
            className={`icon-btn mic ${dict.listening ? "on" : ""}`}
            onClick={dict.toggle}
            disabled={disabled}
            title={dict.state === "listening" ? "Stop dictation" : "Dictate (or press Fn twice on a Mac)"}
          >
            <AnimatePresence mode="wait" initial={false}>
              {dict.listening ? (
                <motion.span key="wave" className="wave" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }}>
                  <i /><i /><i /><i />
                </motion.span>
              ) : (
                <motion.span key="mic" style={{ display: "flex" }} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }}>
                  <Icon name="mic" size={16} />
                </motion.span>
              )}
            </AnimatePresence>
          </button>
          <motion.button
            className="send-btn"
            disabled={!can}
            onClick={onSubmit}
            whileTap={{ scale: 0.88 }}
            animate={{ scale: can ? 1 : 0.94, opacity: can ? 1 : 0.35 }}
            transition={spring}
            title="Send  ⌘↵"
          >
            {busy ? <span className="spin" /> : <Icon name="up" size={16} />}
          </motion.button>
        </div>
      </div>
      {dict.error && <div className="composer2-err">{dict.error}</div>}
    </motion.div>
  );
}
