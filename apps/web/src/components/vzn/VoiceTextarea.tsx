import type { EnvironmentId } from "@t3tools/contracts";
import { useRef, type KeyboardEvent, type ReactNode } from "react";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { TextFieldSpeechControls, useTextFieldSpeech } from "../../speech/useTextFieldSpeech";
import { Textarea, type TextareaProps } from "../ui/textarea";

type VoiceTextareaProps = Omit<TextareaProps, "value" | "onChange" | "ref" | "onSubmit"> & {
  readonly value: string;
  readonly onValueChange: (text: string) => void;
  /** Keeps a recording tied to this field; unique per field. */
  readonly ownerKey: string;
  /** Called with the final text, after any dictation in progress lands. */
  readonly onSend?: (text: string) => void;
  readonly submitKey?: "mod-enter" | "enter";
  /** Shown in the dictation row, before the mic, so a composer keeps its controls on one line. */
  readonly footerStart?: ReactNode;
  /** Shown in the dictation row, after the mic, such as a send button. */
  readonly footerEnd?: ReactNode;
};

/** A textarea with a dictation button, for every place the user describes something. */
export function VoiceTextarea(props: VoiceTextareaProps) {
  const environmentId = usePrimaryEnvironmentId();
  if (environmentId === null) {
    const {
      value,
      onValueChange,
      ownerKey: _ownerKey,
      onSend,
      submitKey,
      footerStart,
      footerEnd,
      ...rest
    } = props;
    const field = (
      <Textarea
        {...rest}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          if (onSend && isSubmitKey(event, submitKey)) {
            event.preventDefault();
            onSend(value);
          }
        }}
      />
    );
    if (footerStart === undefined && footerEnd === undefined) return field;
    return (
      <div className="grid gap-1.5">
        {field}
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">{footerStart}</div>
          {footerEnd}
        </div>
      </div>
    );
  }
  return <SpeechTextarea {...props} environmentId={environmentId} />;
}

function isSubmitKey(event: KeyboardEvent<HTMLTextAreaElement>, key = "mod-enter") {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return false;
  return key === "enter" ? !event.shiftKey : event.metaKey || event.ctrlKey;
}

function SpeechTextarea({
  environmentId,
  value,
  onValueChange,
  ownerKey,
  onSend,
  submitKey,
  disabled,
  footerStart,
  footerEnd,
  ...rest
}: VoiceTextareaProps & { readonly environmentId: EnvironmentId }) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const speech = useTextFieldSpeech({
    environmentId,
    ownerKey: `vzn:${ownerKey}`,
    text: value,
    textareaRef,
    onTextChange: onValueChange,
    disabled,
    offerSetup: true,
  });
  return (
    <div className="grid gap-1.5">
      <Textarea
        {...rest}
        ref={textareaRef}
        disabled={disabled}
        readOnly={speech.freezesEditor}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          if (!onSend || !isSubmitKey(event, submitKey)) return;
          event.preventDefault();
          if (!event.repeat) speech.submitAfterDictation(onSend);
        }}
      />
      <div className="flex flex-wrap items-center justify-end gap-2 empty:hidden">
        {footerStart === undefined ? null : (
          <div className="flex min-w-0 flex-1 items-center gap-2">{footerStart}</div>
        )}
        <TextFieldSpeechControls speech={speech} disabled={disabled ?? false} />
        {footerEnd}
      </div>
    </div>
  );
}
